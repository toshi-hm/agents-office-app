import { TASK_STATUS_LABELS, describeFailure } from '@agents-office-app/domain';
import type {
  Execution,
  OfficeSnapshot,
  Task,
  TaskCompletion,
  TaskCompletionStatus,
} from '@agents-office-app/domain';
import { localDateKey } from '../agent/agent-stats.ts';
import { formatUsage } from '../shared/format-usage.ts';
import { formatDuration } from '../shared/format-utils.ts';

type Entry = { title: string; status: string; summary: string[]; duration: string; usage: string };

type TimedExecution = Readonly<{
  run: Execution;
  startedMs: number;
  finishedMs: number;
}>;

const isCompletionStatus = (status: Task['status']): status is TaskCompletionStatus =>
  status === 'succeeded' || status === 'failed' || status === 'cancelled';

const synthesizeCompletions = (tasks: readonly Task[]): TaskCompletion[] =>
  tasks.flatMap((task, index) =>
    task.completedAt && isCompletionStatus(task.status)
      ? [
          {
            id: index + 1,
            taskId: task.id,
            agentId: task.agentId,
            status: task.status,
            completedAt: task.completedAt,
          },
        ]
      : [],
  );

const computeDuration = (matchedRuns: readonly TimedExecution[]): string => {
  let totalMs = 0;
  let validRuns = 0;
  for (const { startedMs, finishedMs } of matchedRuns) {
    if (!Number.isFinite(startedMs) || !Number.isFinite(finishedMs)) continue;
    totalMs += Math.max(0, finishedMs - startedMs);
    validRuns += 1;
  }
  return validRuns > 0 ? formatDuration(totalMs) : '';
};

const pickSummary = (
  completion: TaskCompletion,
  task: Task,
  matchedRuns: readonly TimedExecution[],
): string => {
  if (completion.status === 'cancelled') return '';
  let matchingStatusSummary = '';
  let latestSummary = '';
  for (let index = matchedRuns.length - 1; index >= 0; index -= 1) {
    const { run } = matchedRuns[index]!;
    const text = run.summary?.trim();
    if (!text) continue;
    if (!latestSummary) latestSummary = text;
    if (run.status === completion.status) {
      matchingStatusSummary = text;
      break;
    }
  }
  if (matchingStatusSummary) return matchingStatusSummary;
  if (latestSummary) return latestSummary;
  if (task.completedAt !== completion.completedAt) return '';
  return completion.status === 'succeeded'
    ? (task.resultSummary?.trim() ?? '')
    : (task.errorMessage?.trim() ?? '');
};

export const buildDailyReport = (
  { agents, tasks, executions, taskCompletions }: OfficeSnapshot,
  day: Date,
) => {
  const date = localDateKey(day);
  const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const groups = new Map<string, { name: string; entries: Entry[] }>();
  const pending: { name: string; title: string }[] = [];
  for (const task of tasks) {
    if (task.status === 'waiting_approval') {
      pending.push({ name: names.get(task.agentId) ?? '削除済みの社員', title: task.title });
    }
  }
  const finishedRunsByTask = new Map<string, TimedExecution[]>();
  for (const run of executions) {
    if (!run.finishedAt) continue;
    const finishedMs = Date.parse(run.finishedAt);
    if (!Number.isFinite(finishedMs)) continue;
    const list = finishedRunsByTask.get(run.taskId) ?? [];
    list.push({
      run,
      startedMs: Date.parse(run.startedAt),
      finishedMs,
    });
    finishedRunsByTask.set(run.taskId, list);
  }
  for (const list of finishedRunsByTask.values()) {
    list.sort((a, b) => {
      if (a.finishedMs !== b.finishedMs) return a.finishedMs - b.finishedMs;
      const aStart = Number.isFinite(a.startedMs) ? a.startedMs : -Infinity;
      const bStart = Number.isFinite(b.startedMs) ? b.startedMs : -Infinity;
      return aStart - bStart;
    });
  }
  const sourceCompletions =
    taskCompletions !== undefined ? taskCompletions : synthesizeCompletions(tasks);
  const sortedCompletions = sourceCompletions
    .map((completion) => ({ completion, completedMs: Date.parse(completion.completedAt) }))
    .filter(({ completedMs }) => Number.isFinite(completedMs))
    .sort((a, b) => a.completedMs - b.completedMs || a.completion.id - b.completion.id);
  const prevCompletedByTask = new Map<string, number>();
  for (const { completion, completedMs } of sortedCompletions) {
    const prevCompletedMs = prevCompletedByTask.get(completion.taskId) ?? -Infinity;
    prevCompletedByTask.set(completion.taskId, completedMs);
    if (localDateKey(new Date(completedMs)) !== date) continue;
    const task = tasksById.get(completion.taskId);
    if (!task) continue;
    const matchedRuns = (finishedRunsByTask.get(completion.taskId) ?? []).filter(
      // Every run since the previous completion belongs to this one, even when it
      // finished on an earlier day (e.g. a delegated run before midnight) (#143).
      (entry) => entry.finishedMs > prevCompletedMs && entry.finishedMs <= completedMs,
    );
    const executionsForEntry = matchedRuns.map((entry) => entry.run);
    const summary = describeFailure(pickSummary(completion, task, matchedRuns));
    const name = names.get(completion.agentId) ?? '削除済みの社員';
    const group = groups.get(completion.agentId) ?? { name, entries: [] };
    group.entries.push({
      title: task.title,
      status: TASK_STATUS_LABELS[completion.status],
      summary: summary ? summary.split(/\r?\n/, 3) : [],
      duration: computeDuration(matchedRuns),
      usage: executionsForEntry.some(
        (run) => run.inputTokens != null || run.outputTokens != null || run.costUsd != null,
      )
        ? formatUsage(executionsForEntry)
        : '',
    });
    groups.set(completion.agentId, group);
  }
  return { date, groups: [...groups.values()], pending };
};

const plain = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}[\]<>#|~]/g, '\\$&');

export const dailyReportMarkdown = ({
  date,
  groups,
  pending,
}: ReturnType<typeof buildDailyReport>): string => {
  const lines = [`# 日報 ${date}`];
  if (!groups.length) lines.push('', 'この日に終了した仕事はありません。');
  for (const { name, entries } of groups) {
    lines.push('', `## ${plain(name)}`, '');
    for (const entry of entries) {
      const duration = entry.duration ? `（所要 ${entry.duration}）` : '';
      lines.push(`- 【${entry.status}】${plain(entry.title)}${duration}`);
      if (entry.usage) lines.push(`  - ${entry.usage}`);
      if (entry.summary.length) lines.push(`  - ${entry.summary.map(plain).join('  \n    ')}`);
    }
  }
  if (pending.length) {
    lines.push('', '## 現在の承認待ち', '');
    for (const { name, title } of pending) lines.push(`- ${plain(name)}：${plain(title)}`);
  }
  return lines.join('\n');
};
