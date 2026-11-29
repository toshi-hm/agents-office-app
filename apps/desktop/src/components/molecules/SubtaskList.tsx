import type { Agent, Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../actions.ts';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

/** The work this task handed to other agents. Choosing one shows that agent. */
export const SubtaskList = ({
  subtasks,
  agents,
  actions,
}: {
  subtasks: readonly Task[];
  agents: readonly Agent[];
  actions: OfficeActions;
}) =>
  subtasks.length === 0 ? null : (
    <ul className="subtasks" aria-label="部下への依頼">
      {subtasks.map((task) => (
        <li key={task.id}>
          <button type="button" className="row" onClick={() => actions.select(task.agentId)}>
            <span className="row__main">
              <span className="row__title">{task.title}</span>
              <span className="row__meta">
                <TaskStatusBadge status={task.status} />
                {agents.find((agent) => agent.id === task.agentId)?.displayName ?? '退職した社員'}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
