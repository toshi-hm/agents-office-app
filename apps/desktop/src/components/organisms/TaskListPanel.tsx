import { useState, type ReactNode } from 'react';
import type { OfficeSnapshot, Task } from '@agents-office-app/domain';
import { filterTasks } from '../../lib/view/task-helpers.ts';
import type { TaskFilter } from '../../lib/view/task-helpers.ts';
import type { OfficeActions } from '../actions.ts';
import { TaskFilterBar } from '../molecules/TaskFilterBar.tsx';
import { TaskListItem } from '../molecules/TaskListItem.tsx';

export function TaskListPanel({
  snapshot,
  actions,
}: {
  snapshot: OfficeSnapshot;
  actions: OfficeActions;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const tasks = filterTasks(snapshot.tasks, filter);
  const names = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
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
          inArchive={filter === 'archived'}
          onOpen={() => {
            // The conversation opens in the inspector, next to the office.
            setOpenId(task.id);
            actions.openTask(task.id);
          }}
          actions={actions}
        />
        {children && <ul className="subtasks" aria-label="部下への依頼">{children.map(renderTask)}</ul>}
      </li>
    );
  };
  return (
    <>
      <TaskFilterBar filter={filter} onChange={setFilter} />
      {roots.length === 0 ? (
        <p className="empty">該当する仕事はありません</p>
      ) : (
        <ul className="list">{roots.map(renderTask)}</ul>
      )}
    </>
  );
}
