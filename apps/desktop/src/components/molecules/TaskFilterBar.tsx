import type { TaskFilter } from '../../domain/task/task-filter.ts';

const FILTERS: readonly (readonly [TaskFilter, string])[] = [
  ['all', 'すべて'],
  ['active', '進行中'],
  ['finished', '終了'],
  ['unread', '未確認'],
  ['archived', 'アーカイブ'],
];

export const TaskFilterBar = ({
  filter,
  unreadCount,
  onChange,
}: {
  filter: TaskFilter;
  unreadCount: number;
  onChange: (filter: TaskFilter) => void;
}) => (
  <div className="filter" role="group" aria-label="仕事の絞り込み">
    {FILTERS.map(([value, label]) => (
      <button
        key={value}
        type="button"
        aria-pressed={filter === value}
        onClick={() => onChange(value)}
      >
        {label}
        {value === 'unread' && <span className="segmented__count">{unreadCount}</span>}
      </button>
    ))}
  </div>
);
