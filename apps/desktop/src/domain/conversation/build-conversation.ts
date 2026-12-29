import type { Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { describeFailure } from '@agents-office-app/domain';
import { stripAnsi } from './log-segments.ts';

/** Who said something in a request's conversation. */
export type Speaker = Readonly<{ kind: 'user' }> | Readonly<{ kind: 'agent'; agentId: string }>;

export type ConversationEntry =
  | Readonly<{
      kind: 'message';
      key: string;
      speaker: Speaker;
      text: string;
      at: string | null;
      /** Progress lines (stderr / system) written while this answer was produced. */
      workLogs: readonly ExecutionLog[];
    }>
  | Readonly<{
      kind: 'handoff';
      key: string;
      from: string;
      task: Task;
      at: string;
      /** Set for a relay: the request this one came from, or the one it handed on to. */
      relation?: 'previous' | 'next';
    }>
  | Readonly<{
      kind: 'notice';
      key: string;
      tone: 'error' | 'info';
      text: string;
      at: string | null;
    }>
  /** The agent is still working on the latest turn. */
  | Readonly<{ kind: 'typing'; key: string; agentId: string; workLogs: readonly ExecutionLog[] }>;

const answerOf = (logs: readonly ExecutionLog[]): string =>
  stripAnsi(
    logs
      .filter((log) => log.stream === 'stdout')
      .map((log) => log.text)
      .join(''),
  ).trim();

const RUNNING_EXECUTIONS = new Set<Execution['status']>([
  'reserved',
  'starting',
  'active',
  'waiting_approval',
  'stopping',
]);

const describePendingRelay = (
  task: Task,
  name: string | undefined,
  nextAgentDeleted: boolean,
): string => {
  const { status } = task;
  if (status === 'failed') return '失敗したため、次の仕事は依頼しません';
  if (status === 'cancelled') return '停止したため、次の仕事は依頼しません';
  if (status === 'succeeded') {
    return task.relay?.rejected
      ? '却下したため、次の仕事は依頼していません'
      : '次の仕事を依頼できませんでした';
  }
  if (!name) return '次に頼む社員は全員退職しています。次の仕事は依頼しません';
  const warning = nextAgentDeleted ? '次に頼む社員が退職しているため、その工程を飛ばします。' : '';
  return `${warning}完了したら、結果を付けて ${name} に次の仕事を依頼します`;
};

type TaskMessage = NonNullable<Task['messages']>[number];

/** One answer, what stands in for it without logs, and the instructions that came after it. */
type Turn = Readonly<{
  run?: Execution | undefined;
  fallback?: string | null | undefined;
  followUps: readonly TaskMessage[];
}>;

/**
 * Pairs runs with instructions. One instruction can take several runs (subtasks came back, the
 * request was resumed, the model was switched), so each run says how many it had been given.
 */
const planTurns = (
  task: Task,
  runs: readonly Execution[],
  instructions: readonly TaskMessage[],
  replies: readonly TaskMessage[],
): readonly Turn[] => {
  // Runs from before revisions were recorded all say 0: assume one run per instruction. Newer runs
  // say 0 too while the first instruction waits, but then the request itself counted it (#222).
  const counted =
    runs.length > 0 &&
    instructions.length > 0 &&
    (task.instructionRevision ?? 0) >= instructions.length;
  if (!counted && !runs.some((run) => run.instructionRevision)) {
    const count = Math.max(runs.length, instructions.length + 1);
    return Array.from({ length: count }, (_, turn) => ({
      run: runs[turn],
      fallback: turn === count - 1 ? task.resultSummary : replies[turn]?.text,
      followUps: instructions.slice(turn, turn + 1),
    }));
  }
  // A run known only from its output has no revision yet; it is the newest one.
  const given = runs.map((run) => run.instructionRevision ?? instructions.length);
  const before = instructions.slice(0, given[0]);
  return [
    ...(before.length ? [{ followUps: before }] : []),
    ...runs.map((run, index) => {
      const followUps = instructions.slice(given[index], given[index + 1]);
      const isLast = index === runs.length - 1;
      return {
        run,
        fallback: isLast && !followUps.length ? task.resultSummary : storedAnswer(run, replies),
        followUps,
      };
    }),
  ];
};

/** The stored reply is longer than the run's summary, which is the end of the same answer. */
const storedAnswer = (run: Execution, replies: readonly TaskMessage[]): string | null => {
  const summary = run.summary?.trim();
  // The next run continues on another model; this one gave no answer.
  if (!summary || summary === 'model_unavailable') return null;
  return replies.find(({ text }) => text.trim().endsWith(summary))?.text ?? summary;
};

/**
 * One request as a chat: the request itself, each answer, each follow-up instruction and the
 * requests handed to subordinates, in the order they happened.
 *
 * Answers come from the logs. When older logs are no longer loaded, the stored copy of the
 * previous answer (`reply`) or the result summary stands in.
 */
export const buildConversation = ({
  task,
  executions,
  logs,
  subtasks,
  requesterId = null,
  relay = {},
}: {
  /** The relay around this request: where it came from and what follows it. */
  relay?: Readonly<{
    from?: Task | undefined;
    next?: Task | undefined;
    nextAgentName?: string | undefined;
    nextAgentDeleted?: boolean;
  }>;
  task: Task;
  /** The agent who handed this request over; null when the user asked. */
  requesterId?: string | null;
  /** Runs of this task, any order. */
  executions: readonly Execution[];
  /** Log lines of this task, any order. */
  logs: readonly ExecutionLog[];
  /** Requests this task handed to other agents, any order. */
  subtasks: readonly Task[];
}): readonly ConversationEntry[] => {
  const requester: Speaker = requesterId
    ? { kind: 'agent', agentId: requesterId }
    : { kind: 'user' };
  const entries: ConversationEntry[] = [];
  // Runs known only from their output (not in the snapshot yet) still get their turn.
  const known = new Set(executions.map((run) => run.id));
  const orphans = new Map<string, Execution>();
  for (const log of logs) {
    if (known.has(log.executionId) || orphans.has(log.executionId)) continue;
    orphans.set(log.executionId, {
      id: log.executionId,
      taskId: task.id,
      agentId: task.agentId,
      slotNo: null,
      provider: task.provider,
      model: task.model,
      effort: task.effort,
      pid: null,
      status: task.completedAt ? 'succeeded' : 'active',
      workspacePath: task.workspacePath,
      startedAt: log.timestamp,
      finishedAt: null,
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
      exitCode: null,
      summary: null,
    });
  }
  const runs = [...executions, ...orphans.values()].sort((a, b) =>
    a.startedAt.localeCompare(b.startedAt),
  );
  const instructions = (task.messages ?? []).filter((message) => message.kind === 'instruction');
  const replies = (task.messages ?? []).filter((message) => message.kind === 'reply');
  const handoffs = [...subtasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const logsByRun = new Map<string, ExecutionLog[]>();
  for (const log of [...logs].sort((a, b) => a.id - b.id)) {
    const group = logsByRun.get(log.executionId) ?? [];
    group.push(log);
    logsByRun.set(log.executionId, group);
  }

  if (relay.from) {
    entries.push({
      kind: 'handoff',
      key: `relay-from:${relay.from.id}`,
      from: relay.from.agentId,
      task: relay.from,
      at: task.createdAt,
      relation: 'previous',
    });
  }
  entries.push({
    kind: 'message',
    key: `request:${task.id}`,
    speaker: requester,
    text: task.prompt,
    at: task.createdAt,
    workLogs: [],
  });

  let handoffIndex = 0;
  const addHandoffsBefore = (time: string | null) => {
    while (handoffIndex < handoffs.length) {
      const next = handoffs[handoffIndex]!;
      if (time !== null && next.createdAt >= time) break;
      entries.push({
        kind: 'handoff',
        key: `handoff:${next.id}`,
        from: task.agentId,
        task: next,
        at: next.createdAt,
      });
      handoffIndex += 1;
    }
  };

  const turns = planTurns(task, runs, instructions, replies);
  for (const [turn, { run, fallback, followUps }] of turns.entries()) {
    const runLogs = run ? (logsByRun.get(run.id) ?? []) : [];
    const workLogs = runLogs.filter((log) => log.stream !== 'stdout');
    const running = run !== undefined && RUNNING_EXECUTIONS.has(run.status);

    addHandoffsBefore(run?.finishedAt ?? null);
    let answer = answerOf(runLogs);
    if (!answer && !running) {
      // Older output may have dropped out of the log buffer.
      answer = describeFailure(fallback?.trim() ?? '');
    }
    if (answer) {
      entries.push({
        kind: 'message',
        key: `answer:${run?.id ?? `turn-${turn}`}`,
        speaker: { kind: 'agent', agentId: task.agentId },
        text: answer,
        at: run?.finishedAt ?? run?.startedAt ?? null,
        workLogs: running ? [] : workLogs,
      });
    }
    if (running) {
      entries.push({ kind: 'typing', key: `typing:${run.id}`, agentId: task.agentId, workLogs });
    }
    for (const nextInstruction of followUps) {
      entries.push({
        kind: 'message',
        key: `instruction:${nextInstruction.id}`,
        speaker: { kind: 'user' },
        text: nextInstruction.text,
        at: turns[turn + 1]?.run?.startedAt ?? null,
        workLogs: [],
      });
    }
  }
  addHandoffsBefore(null);

  if (task.status === 'failed' && task.errorMessage) {
    entries.push({
      kind: 'notice',
      key: `error:${task.id}`,
      tone: 'error',
      text: describeFailure(task.errorMessage),
      at: task.completedAt,
    });
  }
  if (task.status === 'cancelled') {
    entries.push({
      kind: 'notice',
      key: `cancelled:${task.id}`,
      tone: 'info',
      text: '停止しました',
      at: task.completedAt,
    });
  }
  if (relay.next) {
    entries.push({
      kind: 'handoff',
      key: `relay-next:${relay.next.id}`,
      from: task.agentId,
      task: relay.next,
      at: relay.next.createdAt,
      relation: 'next',
    });
  } else if (task.relay?.steps.length) {
    const warning =
      !['succeeded', 'failed', 'cancelled'].includes(task.status) &&
      (relay.nextAgentDeleted || !relay.nextAgentName);
    entries.push({
      kind: 'notice',
      key: `relay:${task.id}`,
      tone: warning ? 'error' : 'info',
      text: describePendingRelay(task, relay.nextAgentName, relay.nextAgentDeleted ?? false),
      at: task.completedAt,
    });
  }
  return entries;
};
