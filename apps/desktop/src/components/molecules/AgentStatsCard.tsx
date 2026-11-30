import type { AgentWorkRecord, Execution } from '@agents-office-app/domain';
import { useNow } from '../../hooks/useNow.ts';
import { summarizeAgentWork } from '../../lib/view/agent-stats.ts';
import { formatDuration, formatRelativeTime } from '../../lib/view/format-utils.ts';

const BAR_MAX_HEIGHT = 36;

export const AgentStatsCard = ({
  agentId,
  work,
  executions,
  now: fixedNow,
}: {
  agentId: string;
  work: AgentWorkRecord | undefined;
  executions: readonly Execution[];
  /** For tests; the card otherwise follows the clock so the week moves on at midnight. */
  now?: number;
}) => {
  const clock = useNow(fixedNow === undefined, 60_000);
  const now = fixedNow ?? clock;
  const stats = summarizeAgentWork(work, executions, agentId, now);
  const peak = Math.max(1, ...stats.daily.map((day) => day.count));
  const weekTotal = stats.daily.reduce((sum, day) => sum + day.count, 0);
  const chartLabel = `直近7日の完了数: ${stats.daily
    .map((day) => `${day.label} ${day.count}件`)
    .join('、')}`;
  return (
    <section className="card">
      <h3 className="section-title">実績</h3>
      <div className="stats-tiles">
        <div className="stats-tile">
          <span className="stats-tile__label">完了</span>
          <span className="stats-tile__value">{stats.succeeded}</span>
        </div>
        <div className="stats-tile">
          <span className="stats-tile__label">失敗</span>
          <span className="stats-tile__value">{stats.failed}</span>
        </div>
        <div className="stats-tile">
          <span className="stats-tile__label">停止</span>
          <span className="stats-tile__value">{stats.cancelled}</span>
        </div>
      </div>
      <dl className="facts">
        <dt>成功率</dt>
        <dd>{stats.successRate === null ? '—' : `${stats.successRate}%`}</dd>
        <dt>平均の実行時間</dt>
        <dd>{stats.averageRunMs === null ? '—' : formatDuration(stats.averageRunMs)}</dd>
        <dt>最後の完了</dt>
        <dd>{stats.lastCompletedAt ? formatRelativeTime(stats.lastCompletedAt, now) : 'まだありません'}</dd>
      </dl>
      <figure className="week-chart">
        <figcaption className="week-chart__caption">直近7日の完了 {weekTotal}件</figcaption>
        <ol className="week-chart__bars" aria-label={chartLabel}>
          {stats.daily.map((day) => (
            <li key={day.date} className="week-chart__day" title={`${day.date}: ${day.count}件`}>
              <span className="week-chart__count" aria-hidden="true">{day.count || ''}</span>
              <span
                className="week-chart__bar"
                aria-hidden="true"
                data-empty={day.count === 0 || undefined}
                style={{ height: day.count ? Math.max(4, (day.count / peak) * BAR_MAX_HEIGHT) : 2 }}
              />
              <span className="week-chart__label" aria-hidden="true">{day.label}</span>
            </li>
          ))}
        </ol>
      </figure>
    </section>
  );
};
