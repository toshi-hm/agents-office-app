import type { Agent, Task } from '@agents-office-app/domain';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

/** Sub-tasks a leader delegated to subordinates; clicking jumps to that agent. */
export const SubtaskList = ({
  subtasks,
  agents,
  onSelectAgent,
}: {
  subtasks: readonly Task[];
  agents: readonly Agent[];
  onSelectAgent: (agentId: string) => void;
}) =>
  subtasks.length === 0 ? null : (
    <ul className="subtasks" aria-label="部下への依頼">
      {subtasks.map((task) => (
        <li key={task.id}>
          <button type="button" className="row" onClick={() => onSelectAgent(task.agentId)}>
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
