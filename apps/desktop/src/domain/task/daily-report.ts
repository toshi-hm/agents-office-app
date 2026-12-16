import { TASK_STATUS_LABELS } from '@agents-office-app/domain';
import type { Execution, OfficeSnapshot } from '@agents-office-app/domain';
import { localDateKey } from '../agent/agent-stats.ts';
import { formatUsage } from '../shared/format-usage.ts';
import { formatDuration } from '../shared/format-utils.ts';

type Entry = { title: string; status: string; summary: string[]; duration: string; usage: string };

export const buildDailyReport = ({ agents, tasks, executions }: OfficeSnapshot, day: Date) => {
  const date = localDateKey(day);
  const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  const groups = new Map<string, { name: string; entries: Entry[] }>();
  const pending: { name: string; title: string }[] = [];
  const runs = new Map<string, Execution[]>();
  for (const run of executions) {
    const list = runs.get(run.taskId) ?? [];
    list.push(run);
    runs.set(run.taskId, list);
  }
  for (const task of tasks) {
    const { agentId, title, status, completedAt } = task;
    const name = names.get(agentId) ?? '削除済みの社員';
    if (status === 'waiting_approval') pending.push({ name, title });
    if (
      !completedAt ||
      !['succeeded', 'failed', 'cancelled'].includes(status) ||
      localDateKey(new Date(completedAt)) !== date
    )
      continue;
    const group = groups.get(agentId) ?? { name, entries: [] };
    const executionsForTask = runs.get(task.id) ?? [];
    const summary = task.resultSummary?.trim() || task.errorMessage?.trim() || '';
    group.entries.push({
      title,
      status: TASK_STATUS_LABELS[status],
      summary: summary ? summary.split(/\r?\n/, 3) : [],
      duration: formatDuration(Date.parse(completedAt) - Date.parse(task.createdAt)),
      usage: executionsForTask.some(
        (run) => run.inputTokens != null || run.outputTokens != null || run.costUsd != null,
      )
        ? formatUsage(executionsForTask)
        : '',
    });
    groups.set(agentId, group);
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
      lines.push(`- 【${entry.status}】${plain(entry.title)}（所要 ${entry.duration}）`);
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
