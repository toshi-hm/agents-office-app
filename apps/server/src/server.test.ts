import { expect, setSystemTime, test } from 'bun:test';
import { version as appVersion } from '../../../package.json';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  Agent,
  ApprovalRequest,
  ExecutionLog,
  OfficeSnapshot,
  OfficeSseEvent,
  Task,
} from '@agents-office-app/domain';
import { openOfficeDb } from './db/open-db.ts';
import { createOfficeServer, type OfficeServerOptions } from './server.ts';

const setup = (options: Partial<OfficeServerOptions> = {}) => {
  const token = 'test-secret';
  const office = createOfficeServer({
    port: 0,
    token,
    demoStepMs: 5,
    observer: { readProcesses: async () => '' },
    ...options,
  });
  const api = (path: string, method = 'GET', data?: unknown) => {
    const init: RequestInit = {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    };
    if (data !== undefined) init.body = JSON.stringify(data);
    return fetch(office.baseUrl + '/api' + path, init);
  };
  const snapshot = async (): Promise<OfficeSnapshot> => (await api('/snapshot')).json();

  const waitFor = async <T>(predicate: (state: OfficeSnapshot) => T | undefined | false) => {
    for (let attempt = 0; attempt < 400; attempt++) {
      const match = predicate(await snapshot());
      if (match) return match;
      await Bun.sleep(5);
    }
    throw new Error('Timed out waiting for office state');
  };

  const task = async (agentId = 'agent-demo', prompt = 'Start work'): Promise<Task> => {
    const response = await api('/tasks', 'POST', {
      title: 'Task',
      prompt,
      agentId,
      provider: 'demo',
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { task: Task }).task;
  };

  return { ...office, token, api, snapshot, waitFor, task };
};

test('HTTP dispatch keeps encoded IDs, invalid paths, methods, authentication and preflight behavior', async () => {
  const office = setup();
  try {
    const updated = await office.api('/agents/agent%2Ddemo', 'PATCH', {
      displayName: 'Decoded ID',
    });
    expect(updated.status).toBe(200);
    expect((await updated.json()).agent.id).toBe('agent-demo');
    for (const path of ['/unknown', '/agents/agent-demo/extra', '/agents/agent-demo/logs/extra']) {
      expect((await office.api(path)).status).toBe(404);
    }
    expect((await office.api('/agents/agent-demo', 'PUT', {})).status).toBe(404);
    expect((await office.api('/agents/%ZZ', 'PATCH', {})).status).toBe(400);
    expect((await office.api('/agents/:id', 'PATCH', {})).status).toBe(404);
    expect((await fetch(`${office.baseUrl}/api/unknown`)).status).toBe(401);
    expect((await fetch(`${office.baseUrl}/api/unknown`, { method: 'OPTIONS' })).status).toBe(204);
  } finally {
    await office.close();
  }
});

test('health, authentication, CORS, agent CRUD, and request validation', async () => {
  const office = setup();
  try {
    const health = await fetch(office.baseUrl + '/api/health');
    expect(await health.json()).toEqual({ ok: true, version: appVersion, pid: process.pid });
    for (const path of ['/snapshot', '/snapshot?token=' + office.token, '/events']) {
      const unauthenticated = await fetch(office.baseUrl + '/api' + path);
      expect(unauthenticated.status).toBe(401);
    }
    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'tauri://localhost',
      'http://tauri.localhost',
    ]) {
      const cors = await fetch(office.baseUrl + '/api/agents', {
        method: 'OPTIONS',
        headers: { Origin: origin },
      });
      expect(cors.status).toBe(204);
      expect(cors.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }
    const rejected = await fetch(office.baseUrl + '/api/health', {
      headers: { Origin: 'http://localhost.evil.test' },
    });
    expect(rejected.headers.has('Access-Control-Allow-Origin')).toBe(false);

    const input = {
      displayName: 'New agent',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    };
    expect((await office.api('/agents', 'POST', { ...input, role: 'bad' })).status).toBe(400);
    expect((await office.api('/agents', 'POST', { ...input, teamId: 'missing' })).status).toBe(404);
    expect(
      (await office.api('/tasks', 'POST', { title: 'Invalid', prompt: 'Work', agentId: 'missing' }))
        .status,
    ).toBe(404);
    const invalidJson = await fetch(office.baseUrl + '/api/agents', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + office.token },
      body: '{',
    });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({ error: 'JSON の形式が正しくありません' });

    const created = await office.api('/agents', 'POST', input);
    expect(created.status).toBe(201);
    const { agent } = (await created.json()) as { agent: Agent };
    const url = '/agents/' + agent.id;
    const update = await office.api(url, 'PATCH', { teamId: 'team-note', statusNote: 'Available' });
    expect(update.status).toBe(200);
    expect(((await update.json()) as { agent: Agent }).agent).toMatchObject({
      teamName: 'note部',
      statusNote: 'Available',
    });
    expect((await office.api(url, 'PATCH', { statusNote: null })).status).toBe(200);
    const removed = await office.api(url, 'DELETE');
    expect(await removed.json()).toEqual({ ok: true });
    expect((await office.api(url, 'DELETE')).status).toBe(404);
    expect((await office.api(url + '/logs')).status).toBe(404);
    expect((await office.api('/tasks/missing/stop', 'POST')).status).toBe(404);
    expect((await office.api('/tasks/missing/logs')).status).toBe(404);
    expect(
      (await office.api('/approvals/missing/decide', 'POST', { decision: 'deny' })).status,
    ).toBe(404);
    expect((await office.api('/demo/scenario', 'POST', { kind: 'missing' })).status).toBe(400);
    expect((await office.api('/missing')).status).toBe(404);
    expect((await office.snapshot()).agents.some(({ id }) => id === agent.id)).toBe(false);
  } finally {
    await office.close();
  }
});

test('retry creates a fresh request only for a failed or cancelled root task with an existing agent', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-retry-'));
  const dbPath = join(directory, 'office.sqlite');
  try {
    const db = openOfficeDb(dbPath);
    const input = {
      title: 'Original title',
      prompt: 'Original prompt',
      agentId: 'agent-demo',
      kind: 'consultation',
      workspacePath: directory,
      // Not the agent's defaults: the retry must keep what the request chose.
      model: 'retry-model',
      effort: 'xhigh',
    } as const;
    const failed = db.finishTask(db.createTask(input).id, 'failed', 'Original error');
    const cancelled = db.finishTask(db.createTask(input).id, 'cancelled', null);
    db.setTaskArchived(cancelled.id, true);
    const succeeded = db.finishTask(db.createTask(input).id, 'succeeded', 'Original result');
    const child = db.finishTask(db.createTask(input, failed.id).id, 'failed', 'Child error');
    const agent = db.createAgent({
      displayName: 'Former agent',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const orphan = db.finishTask(
      db.createTask({ ...input, agentId: agent.id }).id,
      'cancelled',
      null,
    );
    db.deleteAgent(agent.id);
    db.close();

    const office = setup({ dbPath });
    try {
      const retry = (id: string) => office.api('/tasks/' + id + '/retry', 'POST');
      const before = (await office.snapshot()).tasks;
      expect((await retry('missing')).status).toBe(404);
      for (const original of [succeeded, child, orphan]) {
        expect((await retry(original.id)).status).toBe(409);
      }
      expect((await office.snapshot()).tasks).toEqual(before);

      for (const original of [failed, cancelled]) {
        const response = await retry(original.id);
        expect(response.status).toBe(201);
        const { task } = (await response.json()) as { task: Task };
        expect(task.id).not.toBe(original.id);
        expect(task).toMatchObject({
          ...input,
          status: 'queued',
          parentTaskId: null,
          archivedAt: null,
          errorMessage: null,
          completedAt: null,
          resultSummary: null,
        });
        await office.waitFor((state) =>
          state.tasks.find(({ id, status }) => id === task.id && status === 'succeeded'),
        );
      }
      const after = (await office.snapshot()).tasks;
      expect(after).toHaveLength(before.length + 2);
      for (const original of before)
        expect(after.find(({ id }) => id === original.id)).toEqual(original);

      const active = await office.task(input.agentId, 'Approve');
      await office.waitFor((state) =>
        state.tasks.find(({ id, status }) => id === active.id && status === 'waiting_approval'),
      );
      expect((await retry(active.id)).status).toBe(409);
    } finally {
      await office.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('streams SSE snapshots, heartbeat, execution logs, and task completion', async () => {
  const office = setup({ heartbeatMs: 25 });
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 3000);
  try {
    const response = await fetch(office.baseUrl + '/api/events?token=' + office.token, {
      signal: abort.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const task = await office.task();
    const seen = new Set<string>();
    let pending = '';
    while (!['snapshot', 'log', 'task_finished', 'heartbeat'].every((type) => seen.has(type))) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('SSE closed early');
      pending += chunk.value;
      for (let end = pending.indexOf('\n\n'); end !== -1; end = pending.indexOf('\n\n')) {
        const event: OfficeSseEvent = JSON.parse(pending.slice(6, end));
        pending = pending.slice(end + 2);
        seen.add(event.type);
        if (event.type === 'task_finished')
          expect(event.task).toMatchObject({ id: task.id, status: 'succeeded' });
      }
    }
    await reader.cancel();
    const logResponse = await office.api('/tasks/' + task.id + '/logs?limit=2');
    const { logs } = (await logResponse.json()) as { logs: ExecutionLog[] };
    expect(logs).toHaveLength(2);
    expect(logs[0]!.id).toBeLessThan(logs[1]!.id);
    expect(logs[1]!.text).toContain('完了');
    const byAgent = await office.api('/agents/' + task.agentId + '/logs?limit=2');
    expect(await byAgent.json()).toEqual({ logs });
    expect((await office.api('/agents/' + task.agentId + '/logs?limit=-1')).status).toBe(400);
  } finally {
    clearTimeout(deadline);
    abort.abort();
    await office.close();
  }
});

test('approval scenario supports allow, deny and stopping a pending approval', async () => {
  const office = setup();
  try {
    const startApproval = async () => {
      const response = await office.api('/demo/scenario', 'POST', { kind: 'approval' });
      expect(response.status).toBe(200);
      const { startedTaskIds } = (await response.json()) as { startedTaskIds: string[] };
      return office.waitFor((state) =>
        state.approvals.find(({ taskId }) => taskId === startedTaskIds[0]),
      );
    };

    for (const decision of ['allow', 'deny'] as const) {
      const request = await startApproval();
      expect(request.status).toBe('pending');
      const path = '/approvals/' + request.id + '/decide';
      expect((await office.api(path, 'POST', { decision: 'bad' })).status).toBe(400);
      expect((await office.api(path, 'POST', { decision: 'allow', delegations: [] })).status).toBe(
        400,
      );
      expect(
        (
          await office.api(path, 'POST', {
            decision: 'deny',
            delegations: [{ to: 'agent-note-lead', title: 't', instructions: 'i' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await office.api(path, 'POST', {
            decision: 'allow',
            delegations: [{ to: 'agent-note-lead', title: 't', instructions: 'i' }],
          })
        ).status,
      ).toBe(400);
      const busyAgent = await office.api('/agents/' + request.agentId, 'DELETE');
      expect(busyAgent.status).toBe(409);
      expect(await busyAgent.json()).toEqual({
        error: '未完了の仕事があるため、この社員を削除できません',
      });
      const response = await office.api(path, 'POST', { decision });
      expect(response.status).toBe(200);
      const { approval } = (await response.json()) as { approval: ApprovalRequest };
      expect(approval).toMatchObject({
        decision,
        status: decision === 'allow' ? 'approved' : 'rejected',
      });
      expect((await office.api(path, 'POST', { decision })).status).toBe(409);
      const status = decision === 'allow' ? 'succeeded' : 'cancelled';
      await office.waitFor((state) =>
        state.tasks.some((task) => task.id === request.taskId && task.status === status),
      );
    }

    const pending = await startApproval();
    const stopped = await office.api('/tasks/' + pending.taskId + '/stop', 'POST');
    expect(await stopped.json()).toMatchObject({ task: { status: 'cancelled' } });
    const state = await office.snapshot();
    expect(state.approvals.find(({ id }) => id === pending.id)?.status).toBe('expired');
    expect(state.health).toMatchObject({ slotsUsed: 0, pendingApprovals: 0 });
  } finally {
    await office.close();
  }
});

test('four slots dispatch the oldest eligible tasks and stop_all cancels the queue atomically', async () => {
  const office = setup();
  try {
    const agents = (await office.snapshot()).agents;
    const running: Task[] = [];
    for (const agent of agents.slice(0, 4)) running.push(await office.task(agent.id, 'Approve'));
    const blocked = await office.task(running[0]!.agentId, 'Approve');
    const eligible = await office.task(agents[4]!.id, 'Approve');
    const later = await office.task(agents[5]!.id, 'Approve');
    const state = await office.snapshot();
    expect(state.health).toMatchObject({ slotsUsed: 4, queuedTasks: 3 });
    await office.api('/tasks/' + running[1]!.id + '/stop', 'POST');
    const progressed = await office.waitFor(
      (current) => current.executions.some(({ taskId }) => taskId === eligible.id) && current,
    );
    expect(progressed.tasks.find(({ id }) => id === blocked.id)?.status).toBe('queued');
    expect(progressed.tasks.find(({ id }) => id === later.id)?.status).toBe('queued');
    await office.api('/tasks/' + running[0]!.id + '/stop', 'POST');
    await office.waitFor((current) =>
      current.executions.some(({ taskId }) => taskId === blocked.id),
    );
    const stopped = await office.api('/demo/scenario', 'POST', { kind: 'stop_all' });
    expect(await stopped.json()).toEqual({ ok: true, startedTaskIds: [] });
    const settled = await office.snapshot();
    expect(settled.health).toMatchObject({ slotsUsed: 0, queuedTasks: 0, pendingApprovals: 0 });
    expect(settled.tasks.every(({ status }) => status === 'cancelled')).toBe(true);
    expect(settled.executions.some(({ taskId }) => taskId === later.id)).toBe(false);

    const kickoff = await office.api('/demo/scenario', 'POST');
    expect(((await kickoff.json()) as { startedTaskIds: string[] }).startedTaskIds).toHaveLength(4);
    await office.waitFor(
      (current) => current.tasks.filter(({ status }) => status === 'succeeded').length === 4,
    );
  } finally {
    await office.close();
  }
});

test('archives and restores a task and keeps additional instructions in the same thread', async () => {
  const office = setup({ demoStepMs: 30 });
  try {
    const task = await office.task();
    const path = '/tasks/' + task.id;
    const readTask = (snapshot: OfficeSnapshot) =>
      snapshot.tasks.find((candidate) => candidate.id === task.id);
    expect((await office.api(path + '/archive', 'POST')).status).toBe(409);
    expect((await office.api(path + '/instruct', 'POST', { prompt: '  ' })).status).toBe(400);

    await office.waitFor((snapshot) =>
      snapshot.executions.find((run) => run.taskId === task.id && run.status === 'active'),
    );
    expect(
      (await office.api(path + '/instruct', 'POST', { prompt: '  進行中の追加指示  ' })).status,
    ).toBe(200);
    await office.waitFor((snapshot) => readTask(snapshot)?.status === 'succeeded');
    const done = await office.snapshot();
    expect(done.executions.filter((run) => run.taskId === task.id)).toHaveLength(2);
    // The run the instruction interrupted is not counted as a separate success.
    expect(done.agentWork?.[task.agentId]?.succeeded).toBe(1);
    expect(readTask(done)?.messages).toMatchObject([
      { kind: 'instruction', text: '進行中の追加指示' },
      { kind: 'reply', text: 'Taskのデモ作業が完了しました。' },
    ]);

    expect((await office.api(path + '/archive', 'POST')).status).toBe(200);
    expect(readTask(await office.snapshot())?.archivedAt).toBeTruthy();
    expect((await office.api(path + '/instruct', 'POST', { prompt: '復元が必要' })).status).toBe(
      409,
    );
    expect((await office.api(path + '/restore', 'POST')).status).toBe(200);
    expect(readTask(await office.snapshot())?.archivedAt).toBeNull();

    expect(
      (await office.api(path + '/instruct', 'POST', { prompt: '完了後の追加指示' })).status,
    ).toBe(200);
    await office.waitFor((snapshot) => readTask(snapshot)?.status === 'succeeded');
    const continued = await office.snapshot();
    expect(continued.tasks.filter(({ id }) => id === task.id)).toHaveLength(1);
    expect(continued.executions.filter((run) => run.taskId === task.id)).toHaveLength(3);
    // The follow-up is new work; the earlier success stays on the record.
    expect(continued.agentWork?.[task.agentId]?.succeeded).toBe(2);
    expect(readTask(continued)?.messages?.at(-1)).toMatchObject({
      kind: 'instruction',
      text: '完了後の追加指示',
    });

    // Prompt length limit (4000 chars including attachment paths).
    const overPrompt =
      'あ'.repeat(3950) +
      '\n\n添付ファイル:\n- /Users/demo/project/file-one.ts\n- /Users/demo/project/file-two.ts';
    expect(overPrompt.length).toBeGreaterThan(4000);
    const rejected = await office.api(path + '/instruct', 'POST', { prompt: overPrompt });
    expect(rejected.status).toBe(400);
    const rejectedBody = (await rejected.json()) as { error: string };
    expect(rejectedBody.error).toContain('4000');
    expect(rejectedBody.error).toContain('文字まで');

    const exact = await office.api(path + '/instruct', 'POST', { prompt: 'あ'.repeat(4000) });
    expect(exact.status).toBe(200);
    await office.waitFor((snapshot) => readTask(snapshot)?.status === 'succeeded');
  } finally {
    await office.close();
  }
});

test('keeps a pasted file in the attachments folder and answers its path', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-attachments-'));
  const office = setup({ attachmentsDir: dir });
  try {
    const auth = { Authorization: 'Bearer ' + office.token };
    const send = (name: string) =>
      fetch(`${office.baseUrl}/api/attachments?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: auth,
        body: new Uint8Array([1, 2, 3]),
      });
    const saved = await send('../../スクショ.png');
    expect(saved.status).toBe(200);
    const { path } = (await saved.json()) as { path: string };
    expect(path.startsWith(dir + '/')).toBe(true);
    expect(path.endsWith('/スクショ.png')).toBe(true);
    expect(new Uint8Array(await Bun.file(path).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    // The same name again gets a folder of its own.
    const again = (await (await send('スクショ.png')).json()) as { path: string };
    expect(again.path).not.toBe(path);
    // Too long for a file system: the type of the file is still in its name (#213).
    const long = await send(`${'あ'.repeat(130)}😀.png`);
    expect(long.status).toBe(200);
    const longPath = ((await long.json()) as { path: string }).path;
    expect(longPath).toMatch(/\/あ+\.png$/);
    expect(new Uint8Array(await Bun.file(longPath).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(
      (await fetch(`${office.baseUrl}/api/attachments`, { method: 'POST', body: 'x' })).status,
    ).toBe(401);
  } finally {
    await office.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stores, serves and clears an agent face picture', async () => {
  const office = setup();
  try {
    const path = office.baseUrl + '/api/agents/agent-demo/avatar';
    const auth = { Authorization: 'Bearer ' + office.token };
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    expect((await fetch(path, { headers: auth })).status).toBe(404);
    expect(
      (await fetch(path, { method: 'POST', headers: auth, body: 'not an image' })).status,
    ).toBe(415);
    const tooLarge = new Uint8Array(512 * 1024 + 1);
    tooLarge.set(png);
    expect((await fetch(path, { method: 'POST', headers: auth, body: tooLarge })).status).toBe(413);

    const saved = await fetch(path, { method: 'POST', headers: auth, body: png });
    expect(saved.status).toBe(200);
    const { agent } = (await saved.json()) as { agent: Agent };
    expect(typeof agent.avatarUpdatedAt).toBe('string');
    const state = await office.snapshot();
    expect(state.agents.find(({ id }) => id === 'agent-demo')?.avatarUpdatedAt).toBe(
      agent.avatarUpdatedAt,
    );

    const served = await fetch(path, { headers: auth });
    expect(served.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
    expect((await fetch(path)).status).toBe(401);

    const cleared = await fetch(path, { method: 'DELETE', headers: auth });
    expect(((await cleared.json()) as { agent: Agent }).agent.avatarUpdatedAt).toBeNull();
    expect((await fetch(path, { headers: auth })).status).toBe(404);
  } finally {
    await office.close();
  }
});

test('announces that an error mark has run out, although nothing changed (#223)', async () => {
  const office = setup({ heartbeatMs: 20 });
  const stream = await office.api('/events');
  const activities: (string | undefined)[] = [];
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of stream.body!) {
      buffer += decoder.decode(chunk, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop()!;
      for (const part of parts) {
        const event = JSON.parse(part.replace(/^data: /, '')) as OfficeSseEvent;
        if (event.type === 'snapshot')
          activities.push(event.snapshot.agentActivities['agent-dev-claude']);
      }
    }
  })().catch(() => {});
  const pushed = async (activity: string) => {
    for (let attempt = 0; attempt < 400 && activities.at(-1) !== activity; attempt++)
      await Bun.sleep(5);
    expect(activities.at(-1)).toBe(activity);
  };
  try {
    await office.api('/tasks', 'POST', {
      title: 'Task',
      prompt: 'x',
      agentId: 'agent-dev-claude',
      workspacePath: '/no-such-directory',
    });
    await pushed('error');
    // Let a beat see the error before the clock moves on.
    await Bun.sleep(100);
    setSystemTime(new Date(Date.now() + 6 * 60_000));
    await pushed('idle');
  } finally {
    setSystemTime();
    await office.close();
    await reading;
  }
});

test('announces that a published error mark has expired before the first heartbeat', async () => {
  const office = setup({ heartbeatMs: 1000 });
  const stream = await office.api('/events');
  const activities: (string | undefined)[] = [];
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of stream.body!) {
      buffer += decoder.decode(chunk, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop()!;
      for (const part of parts) {
        const event = JSON.parse(part.replace(/^data: /, '')) as OfficeSseEvent;
        if (event.type === 'snapshot')
          activities.push(event.snapshot.agentActivities['agent-dev-claude']);
      }
    }
  })().catch(() => {});
  const pushed = async (activity: string) => {
    for (let attempt = 0; attempt < 400 && activities.at(-1) !== activity; attempt++)
      await Bun.sleep(5);
    expect(activities.at(-1)).toBe(activity);
  };
  try {
    await office.api('/tasks', 'POST', {
      title: 'Task',
      prompt: 'x',
      agentId: 'agent-dev-claude',
      workspacePath: '/no-such-directory',
    });
    await pushed('error');
    // Simulate sleep or a clock change before a heartbeat observes the error.
    setSystemTime(new Date(Date.now() + 6 * 60_000));
    // A fresh subscriber sees idle immediately, but must not erase the older client's error mark.
    const fresh = await office.api('/events');
    const freshReader = fresh.body!.getReader();
    const initial = JSON.parse(
      new TextDecoder().decode((await freshReader.read()).value).replace(/^data: /, ''),
    ) as OfficeSseEvent;
    expect(
      initial.type === 'snapshot' && initial.snapshot.agentActivities['agent-dev-claude'],
    ).toBe('idle');
    await freshReader.cancel();
    await pushed('idle');
  } finally {
    setSystemTime();
    await office.close();
    await reading;
  }
});
