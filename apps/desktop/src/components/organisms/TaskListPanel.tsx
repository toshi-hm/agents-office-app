import { useState, type ReactNode } from 'react';
import type { OfficeSnapshot, Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import { projectNameOf } from '../../domain/project/project-format.ts';
import { filterTasks } from '../../domain/task/task-filter.ts';
import type { TaskFilter } from '../../domain/task/task-filter.ts';
import { searchTasks } from '../../domain/task/task-search.ts';
import { TaskFilterBar } from '../molecules/TaskFilterBar.tsx';
import { ReservationListItem } from '../molecules/ReservationListItem.tsx';
import { TaskListItem } from '../molecules/TaskListItem.tsx';
import { TaskSearchField } from '../molecules/TaskSearchField.tsx';

export const TaskListPanel = ({
  snapshot,
  actions,
}: {
  snapshot: OfficeSnapshot;
  actions: OfficeActions;
}) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [query, setQuery] = useState('');
  const names = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
  const reservations = (snapshot.schedules ?? [])
    .filter((schedule) => schedule.runAt !== null)
    .sort((a, b) => (a.runAt ?? '').localeCompare(b.runAt ?? ''));
  const now = new Date(useNow(reservations.length > 0, 30_000));
  const tasks = searchTasks(filterTasks(snapshot.tasks, filter), query, names);
  const searched = query.trim();
  const allById = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const visibleIds = new Set(tasks.map((task) => task.id));
  const byParent = new Map<string, Task[]>();
  const roots: Task[] = [];
  for (const task of tasks) {
    let parentId = task.parentTaskId;
    // A filtered-out intermediate request can still have a visible ancestor.
    while (parentId && !visibleIds.has(parentId)) {
      parentId = allById.get(parentId)?.parentTaskId;
    }
    if (parentId) {
      const children = byParent.get(parentId) ?? [];
      children.push(task);
      byParent.set(parentId, children);
    } else {
      roots.push(task);
    }
  }
  const renderTask = (task: Task): ReactNode => {
    const children = byParent.get(task.id);
    return (
      <li key={task.id}>
        <TaskListItem
          task={task}
          agentName={names.get(task.agentId) ?? '退職した社員'}
          selected={openId === task.id}
          stopBusy={actions.isBusy(`stop:${task.id}`)}
          archiveBusy={actions.isBusy(`archive:${task.id}`)}
          inArchive={filter === 'archived'}
          onOpen={() => {
            // The conversation opens in the inspector, next to the office.
            setOpenId(task.id);
            actions.openTask(task.id);
          }}
          onStop={actions.stopTask}
          onArchive={actions.archiveTask}
        />
        {children && (
          <ul className="subtasks" aria-label="部下への依頼">
            {children.map(renderTask)}
          </ul>
        )}
      </li>
    );
  };
  return (
    <>
      {reservations.length > 0 && (
        <section aria-label="予約">
          <h3 className="section-title">予約</h3>
          <ul className="schedule-list">
            {reservations.map((reservation) => (
              <ReservationListItem
                key={reservation.id}
                reservation={reservation}
                agentName={names.get(reservation.agentId) ?? null}
                projectName={projectNameOf(snapshot.projects ?? [], reservation.projectId)}
                now={now}
                busy={actions.isBusy(`reservation:${reservation.id}`)}
                onSend={() => actions.sendReservation(reservation.id)}
                onCancel={() => actions.cancelReservation(reservation.id)}
              />
            ))}
          </ul>
        </section>
      )}
      <TaskSearchField query={query} onChange={setQuery} />
      <TaskFilterBar filter={filter} onChange={setFilter} />
      {/* One region stays mounted so screen readers hear every change of the result. */}
      <p className="task-search__count" aria-live="polite">
        {searched
          ? roots.length
            ? `${tasks.length}件が一致`
            : `「${searched}」に一致する仕事はありません`
          : ''}
      </p>
      {roots.length === 0 ? (
        !searched && <p className="empty">該当する仕事はありません</p>
      ) : (
        <ul className="list">{roots.map(renderTask)}</ul>
      )}
    </>
  );
};
