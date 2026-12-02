import { CircleCheck } from 'lucide-react';
import { TASK_STATUS_LABELS } from '@agents-office-app/domain';
import type { TaskStatus } from '@agents-office-app/domain';

export const TaskStatusBadge = ({ status }: { status: TaskStatus }) => (
  <span className="chip" data-status={status}>
    {status === 'succeeded' && <CircleCheck size={11} aria-hidden="true" />}
    {TASK_STATUS_LABELS[status]}
  </span>
);
