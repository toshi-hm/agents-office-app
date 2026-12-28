import { X } from 'lucide-react';
import type { ExecutionLog, OfficeSnapshot, Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { IconButton } from '../atoms/IconButton.tsx';
import { CurrentTaskCard } from './CurrentTaskCard.tsx';

/** A request whose agent was deleted: the conversation stays readable, without a reply box. */
export const DeletedAgentTask = ({
  snapshot,
  task,
  avatarUrls,
  logs,
  actions,
}: {
  snapshot: OfficeSnapshot;
  task: Task;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
}) => {
  const history = snapshot.tasks.filter((t) => t.agentId === task.agentId && !t.archivedAt);
  return (
    <div className="inspector__agent">
      <header className="profile">
        <div className="profile__text">
          <h2>退職した社員</h2>
          <p>担当した依頼の記録です</p>
        </div>
        <IconButton
          aria-label="依頼の表示を閉じる"
          title="依頼の表示を閉じる"
          onClick={() => actions.select(null)}
        >
          <X size={15} aria-hidden="true" />
        </IconButton>
      </header>
      <div className="inspector__panel inspector__panel--conversation">
        <CurrentTaskCard
          task={task}
          history={history.includes(task) ? history : [task, ...history]}
          allTasks={snapshot.tasks}
          executions={snapshot.executions}
          agents={snapshot.agents}
          avatarUrls={avatarUrls}
          queuedCount={0}
          logs={logs}
          actions={actions}
        />
      </div>
    </div>
  );
};
