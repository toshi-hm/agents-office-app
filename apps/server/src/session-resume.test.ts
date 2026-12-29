import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openOfficeDb, type OfficeDb } from './db.ts';
import { createProfileStore, type ProfileStore } from './profiles/profile-store.ts';
import { createRunner } from './runner.ts';
import { createOfficeServer } from './server.ts';

type RecordedCall = { cli: string; args: string[] };

const makeSessionCli = (logPath: string) => `#!/usr/bin/env bun
import { appendFileSync, readFileSync } from 'node:fs';
const cli = process.argv[1].split('/').at(-1);
const args = process.argv.slice(2);
if (args.join(' ') === 'mcp list --json') { console.log('[]'); process.exit(0); }
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ cli, args }) + '\\n');
const prompt = args.at(-1).replace(/^--print=/, '');

if (cli === 'claude') {
  const resumeIdx = args.indexOf('--resume');
  const resumeId = resumeIdx >= 0 ? args[resumeIdx + 1] : null;
  if (resumeId === 'expired-sess') {
    console.error('Error: No conversation found with session ID: expired-sess');
    process.exit(1);
  }
  const sid = resumeId ?? (prompt.includes('EXPIRE_NEXT') ? 'expired-sess' : prompt.includes('NO_SESSION') ? '' : 'claude-sess-1');
  if (sid) console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'test-model', session_id: sid }));
  if (prompt.includes('DELEGATE_TEST') && !resumeId) {
    const text = '割り当てます。\\n\\n\`\`\`agents-office\\n' + JSON.stringify({
      delegate: [{ to: 'agent-note-lead', title: '調査', instructions: '調べて' }]
    }) + '\\n\`\`\`';
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid }));
  } else if (prompt.includes('LEAVE_CHILD')) {
    Bun.spawn(['sleep', '20'], { stdio: ['ignore', 'inherit', 'inherit'] }).unref();
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: sid }));
    process.exit(0);
  } else if (prompt.includes('SUB_HANG')) {
    await Bun.sleep(60_000);
  } else if (prompt.includes('DELEGATE_TWO') && !resumeId) {
    const text = '割り当てます。\\n\\n\`\`\`agents-office\\n' + JSON.stringify({
      delegate: [
        { to: 'agent-note-lead', title: '完了する調査', instructions: 'SUB_DONE_MARKER' },
        { to: 'agent-dev-lead', title: '止まる調査', instructions: 'SUB_HANG' },
        ...(prompt.includes('UNKNOWN_ASSIGNEE') ? [{ to: 'nobody', title: '不明', instructions: 'x' }] : []),
      ]
    }) + '\\n\`\`\`';
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid }));
  } else if (prompt.includes('FAIL_FIRST') && !resumeId && !prompt.includes('これまでの経過')) {
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '途中で失敗' }] } }));
    console.error('boom');
    process.exit(1);
  } else {
    const answer = resumeId ? 'resumed:' + resumeId + ':' + prompt : 'fresh:' + prompt;
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id: sid }));
  }
} else if (cli === 'codex') {
  const resumeIdx = args.indexOf('resume');
  const resumeId = resumeIdx >= 0 ? args[resumeIdx + 2] : null;
  const tid = resumeId ?? 'codex-thread-1';
  console.log(JSON.stringify({ type: 'thread.started', thread_id: tid }));
  if (prompt.includes('LIMIT_SWITCH')) {
    console.error("ERROR: You've hit your usage limit.");
    process.exit(1);
  }
  if (prompt.includes('FAIL_CODEX') && !resumeId) {
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '途中まで完了' } }));
    console.error('transient failure');
    process.exit(1);
  }
  // Like codex 0.172, a resumed thread reports the usage of all its runs together.
  const total = readFileSync(${JSON.stringify(logPath)}, 'utf8').split('\\n').filter((line) => line.includes('"cli":"codex"')).length;
  const answer = resumeId ? 'codex-resumed:' + resumeId : 'codex-fresh';
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10 * total, output_tokens: 5 * total } }));
} else {
  console.log(JSON.stringify({ event: 'init', init: { model: 'test-model', conversation_id: 'agy-conv-1' } }));
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'agy-ok' } }));
}
`;

const ENDED = ['succeeded', 'failed', 'cancelled'];
let directory = '';
let callLog = '';
let oldPath: string | undefined;
let db: OfficeDb;
let profiles: ProfileStore;
let runner: ReturnType<typeof createRunner>;

const readCalls = (): RecordedCall[] =>
  readFileSync(callLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RecordedCall);

const waitUntil = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error('Timed out waiting for task');
};

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'agents-office-session-resume-'));
  callLog = join(directory, 'calls.jsonl');
  await Bun.write(callLog, '');
  const cliScript = makeSessionCli(callLog);
  for (const name of ['claude', 'codex', 'agy']) {
    await Bun.write(join(directory, name), cliScript);
    chmodSync(join(directory, name), 0o755);
  }
  oldPath = process.env.PATH;
  process.env.PATH = `${directory}:${oldPath}`;
  db = openOfficeDb();
  profiles = createProfileStore(join(directory, 'agents'));
  runner = createRunner(
    db,
    () => {},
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

describe('CLI session resume (#138)', () => {
  test('saves session_id and uses --resume with a concise prompt on follow-up instruction', async () => {
    db.updateSettings({ commonPrompt: 'COMMON_RULE_MARKER' });
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '最初の依頼',
        prompt: 'INITIAL_REQUEST_MARKER',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    const firstExec = db.snapshot().executions.find((run) => run.taskId === task!.id);
    expect(firstExec?.sessionId).toBe('claude-sess-1');

    runner.instruct(task!.id, 'FOLLOW_UP_MARKER');
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    const calls = readCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args).toContain('--resume');
    expect(calls[1]!.args[calls[1]!.args.indexOf('--resume') + 1]).toBe('claude-sess-1');
    const resumedPrompt = calls[1]!.args.at(-1)!;
    expect(resumedPrompt).toContain('FOLLOW_UP_MARKER');
    expect(resumedPrompt).not.toContain('COMMON_RULE_MARKER');
    expect(resumedPrompt).not.toContain('INITIAL_REQUEST_MARKER');
  });

  test('runs an instruction sent before the CLI starts only once (#194)', async () => {
    const checked = Promise.withResolvers<null>();
    await runner.close();
    runner = createRunner(
      db,
      () => {},
      () => {},
      1,
      profiles,
      { ready: () => checked.promise },
    );
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '依頼',
        prompt: 'INITIAL_REQUEST_MARKER',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'running');
    runner.instruct(task!.id, 'EARLY_MARKER');
    checked.resolve(null);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    expect(readCalls()).toHaveLength(1);
    expect(readCalls()[0]!.args.at(-1)).toContain('EARLY_MARKER');
    const runs = db.snapshot().executions.filter((run) => run.taskId === task!.id);
    expect(runs.map((run) => run.instructionRevision)).toEqual([1]);

    // Nor is it repeated to the session with the next instruction.
    runner.instruct(task!.id, 'LATER_MARKER');
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    expect(readCalls()[1]!.args.at(-1)).toContain('LATER_MARKER');
    expect(readCalls()[1]!.args.at(-1)).not.toContain('EARLY_MARKER');
  });

  test('resumes parent session on delegation re-round with subtask reports only', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '委譲テスト',
        prompt: 'DELEGATE_TEST',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    const claudeCalls = readCalls().filter((call) => call.cli === 'claude');
    expect(claudeCalls).toHaveLength(3);
    const parentResumeCall = claudeCalls[2]!;
    expect(parentResumeCall.args).toContain('--resume');
    expect(parentResumeCall.args[parentResumeCall.args.indexOf('--resume') + 1]).toBe(
      'claude-sess-1',
    );
    const secondPrompt = parentResumeCall.args.at(-1)!;
    expect(secondPrompt).toContain('## 部下の報告');
    expect(secondPrompt).not.toContain('第1回のあなたの返答');
  });

  test('passes on reports the session has not seen when a stopped delegating request resumes', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '停止した委譲',
        prompt: 'DELEGATE_TWO',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    const children = () => db.listChildren(task!.id);
    await waitUntil(
      () =>
        children().some((child) => child.status === 'succeeded') &&
        children().some((child) => child.status === 'running'),
    );
    await runner.stop(task!.id);
    expect(db.requireTask(task!.id).status).toBe('cancelled');

    runner.resume(task!.id);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    const resumed = readCalls().at(-1)!.args;
    expect(resumed).toContain('--resume');
    expect(resumed.at(-1)).toContain('## 部下の報告');
    expect(resumed.at(-1)).toContain('SUB_DONE_MARKER');

    // The session has the reports now, so a later instruction does not repeat them.
    runner.instruct(task!.id, 'AFTER_REPORTS');
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    const followUp = readCalls().at(-1)!.args.at(-1)!;
    expect(followUp).toContain('AFTER_REPORTS');
    expect(followUp).not.toContain('## 部下の報告');
  });

  test('tells a resumed session what its stopped round could not do', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '一部だけ依頼できた委譲',
        prompt: 'DELEGATE_TWO UNKNOWN_ASSIGNEE',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'delegated');
    await runner.stop(task!.id);
    runner.resume(task!.id);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    const resumed = readCalls().at(-1)!.args;
    expect(resumed).toContain('--resume');
    expect(resumed.at(-1)).toContain('反映できなかったこと:\nnobody には依頼できません');
  });

  test('counts only its own tokens for each run of a resumed codex thread (#190)', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: 'トークン',
        prompt: 'COUNT',
        provider: 'codex',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    const done = () => db.requireTask(task!.id).status === 'succeeded';
    await waitUntil(done);
    for (const text of ['二回目', '三回目']) {
      runner.instruct(task!.id, text);
      await waitUntil(done);
    }
    const runs = db.snapshot().executions.filter((run) => run.taskId === task!.id);
    expect(runs.map((run) => [run.inputTokens, run.outputTokens])).toEqual([
      [10, 5],
      [10, 5],
      [10, 5],
    ]);
  });

  test('saves codex thread_id and resumes a failed task via runner.resume', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: 'Codex再開',
        prompt: 'FAIL_CODEX',
        provider: 'codex',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'failed');
    expect(db.snapshot().executions.find((run) => run.taskId === task!.id)?.sessionId).toBe(
      'codex-thread-1',
    );

    const reopened = runner.resume(task!.id);
    expect(reopened.id).toBe(task!.id);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    const calls = readCalls();
    expect(calls).toHaveLength(2);
    const resumeIdx = calls[1]!.args.indexOf('resume');
    expect(resumeIdx).toBeGreaterThan(0);
    expect(calls[1]!.args.slice(resumeIdx, resumeIdx + 3)).toEqual([
      'resume',
      '--',
      'codex-thread-1',
    ]);
    expect(calls[1]!.args.at(-1)).toContain('前回の実行は途中で中断しました');
  });

  test('does not pass --resume when switching to another provider/model', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: 'モデル切替',
        prompt: 'LIMIT_SWITCH',
        provider: 'codex',
        model: 'gpt-6.2-astra',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => ENDED.includes(db.requireTask(task!.id).status));
    expect(db.requireTask(task!.id).status).toBe('succeeded');

    const calls = readCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.cli).toBe('codex');
    expect(calls[1]!.cli).not.toBe('codex');
    expect(calls[1]!.args).not.toContain('--resume');
    expect(calls[1]!.args).not.toContain('resume');
    expect(calls[1]!.args.at(-1)).toContain('LIMIT_SWITCH');
  });

  test('falls back transparently to full prompt when --resume fails', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: 'フォールバック',
        prompt: 'EXPIRE_NEXT',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    runner.instruct(task!.id, 'AFTER_EXPIRE');
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');

    const calls = readCalls();
    expect(calls).toHaveLength(3);
    // 2nd call attempted --resume expired-sess and failed
    expect(calls[1]!.args).toContain('--resume');
    // 3rd call fell back without --resume and sent the full prompt including original + instruction
    expect(calls[2]!.args).not.toContain('--resume');
    expect(calls[2]!.args.at(-1)).toContain('EXPIRE_NEXT');
    expect(calls[2]!.args.at(-1)).toContain('AFTER_EXPIRE');
    const logs = db
      .listLogs('task', task!.id, 200)
      .map((entry) => entry.text)
      .join('');
    expect(logs).toContain('セッションを再開できなかったため、通常の方式でやり直します。');
  });

  test('resumes after server_restarted recovery and falls back when no sessionId exists', async () => {
    const [withSession] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '再起動復旧',
        prompt: 'FAIL_FIRST',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(withSession!.id).status === 'failed');
    // Simulate a server_restarted failure with a persisted sessionId.
    const exec = db.beginExecution(crypto.randomUUID(), db.requireTask(withSession!.id), 1);
    db.recordSessionId(exec.id, 'claude-sess-1');
    db.recover();
    expect(db.requireTask(withSession!.id).errorMessage).toBe('server_restarted');

    runner.resume(withSession!.id);
    await waitUntil(() => db.requireTask(withSession!.id).status === 'succeeded');
    expect(readCalls().at(-1)!.args).toContain('--resume');

    // No sessionId: resume falls back cleanly to a fresh run.
    const [withoutSession] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: 'IDなし再開',
        prompt: 'NO_SESSION FAIL_FIRST',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(withoutSession!.id).status === 'failed');
    expect(
      db.snapshot().executions.find((run) => run.taskId === withoutSession!.id)?.sessionId,
    ).toBeNull();
    runner.resume(withoutSession!.id);
    await waitUntil(() => db.requireTask(withoutSession!.id).status === 'succeeded');
    expect(readCalls().at(-1)!.args).not.toContain('--resume');
  });

  test('POST /api/tasks/:id/resume reopens failed/cancelled tasks and rejects ineligible ones', async () => {
    const server = await createOfficeServer({
      dbPath: join(directory, 'http.sqlite'),
      port: 0,
      token: 'secret',
      demoStepMs: 1,
    });
    const headers = { Authorization: 'Bearer secret', 'Content-Type': 'application/json' };
    try {
      const created = (
        await (
          await fetch(`${server.baseUrl}/api/tasks`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              agentId: 'agent-president',
              title: 'HTTP再開',
              prompt: 'FAIL_FIRST',
              provider: 'claude',
              model: 'test-model',
              workspacePath: directory,
            }),
          })
        ).json()
      ).task as { id: string };
      const getStatus = async (taskId: string) => {
        const snap = (await (
          await fetch(`${server.baseUrl}/api/snapshot`, {
            headers: { Authorization: 'Bearer secret' },
          })
        ).json()) as { tasks: { id: string; status: string }[] };
        return snap.tasks.find((item) => item.id === taskId)?.status;
      };
      const waitStatus = async (taskId: string, expected: string) => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if ((await getStatus(taskId)) === expected) return;
          await Bun.sleep(10);
        }
        throw new Error(`Timed out waiting for ${expected}`);
      };
      await waitStatus(created.id, 'failed');

      const res = await fetch(`${server.baseUrl}/api/tasks/${created.id}/resume`, {
        method: 'POST',
        headers: { Authorization: 'Bearer secret' },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { task: { id: string; status: string } };
      expect(body.task.id).toBe(created.id);
      await waitStatus(created.id, 'succeeded');

      // Cannot resume a succeeded task
      const conflict = await fetch(`${server.baseUrl}/api/tasks/${created.id}/resume`, {
        method: 'POST',
        headers: { Authorization: 'Bearer secret' },
      });
      expect(conflict.status).toBe(409);
    } finally {
      await server.close();
    }
  });

  test('stopping does not wait for the integration check (#187)', async () => {
    const waiting = createRunner(
      db,
      () => {},
      () => {},
      1,
      profiles,
      { ready: () => new Promise(() => {}) },
    );
    const [task] = waiting.enqueue([
      {
        agentId: 'agent-president',
        title: '停止',
        prompt: 'STOP',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    await waitUntil(() => db.requireTask(task!.id).status === 'running');
    const stopped = await Promise.race([waiting.stop(task!.id), Bun.sleep(1000)]);
    expect(stopped?.status).toBe('cancelled');
    expect(readCalls()).toHaveLength(0);
    await waiting.close();
  });

  test('a resumed session is told that its plan was denied, once', async () => {
    db.updateSettings({ planApproval: true });
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '分担',
        prompt: 'DELEGATE_TEST',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    const pending = () => db.snapshot().approvals.find(({ status }) => status === 'pending');
    const finished = () => db.requireTask(task!.id).status === 'succeeded';
    await waitUntil(() => pending() !== undefined);
    runner.decide(pending()!.id, 'deny');
    await waitUntil(finished);

    runner.instruct(task!.id, 'FIRST_FOLLOW_UP');
    await waitUntil(finished);
    runner.instruct(task!.id, 'SECOND_FOLLOW_UP');
    await waitUntil(finished);

    const [first, second] = readCalls()
      .filter(({ args }) => args.includes('--resume'))
      .map(({ args }) => args.at(-1)!);
    expect(first).toContain('割り当て計画は承認されなかったため、子タスクは作成していません');
    expect(first).toContain('FIRST_FOLLOW_UP');
    expect(second).not.toContain('割り当て計画は承認されなかった');
    // The record is for the CLI only; the conversation already shows the answer that says so.
    const shown = db.snapshot().tasks.find(({ id }) => id === task!.id);
    expect(shown?.messages?.every(({ kind }) => kind !== ('outcome' as string))).toBe(true);
  });

  test('a process left behind with the output open does not keep the request running', async () => {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '起動したまま',
        prompt: 'LEAVE_CHILD',
        provider: 'claude',
        model: 'test-model',
        workspacePath: directory,
      },
    ]);
    // `waitUntil` gives up after about 5 seconds; the child lives for 20.
    await waitUntil(() => db.requireTask(task!.id).status === 'succeeded');
    expect(db.getResult(task!.id)).toBe('done');
  }, 10_000);
});
