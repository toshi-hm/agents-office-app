import { X } from 'lucide-react';
import { ROLE_LABELS } from '@agents-office-app/domain';
import type { Agent, OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import {
  describeExternalLocation,
  describeExternalSessionDetail,
} from '../../domain/office/external-location.ts';
import { getCurrentTask, isTaskActive } from '../../domain/task/task-filter.ts';
import { ActivityBadge } from '../atoms/ActivityBadge.tsx';
import { Avatar } from '../atoms/Avatar.tsx';
import { IconButton } from '../atoms/IconButton.tsx';
import { MiniPopoverActions } from '../molecules/MiniPopoverActions.tsx';

export const MiniAgentPopover = ({
  snapshot,
  agent,
  avatarUrl,
  actions,
  onExpand,
}: {
  snapshot: OfficeSnapshot;
  agent: Agent;
  avatarUrl?: string | null | undefined;
  actions: OfficeActions;
  onExpand: () => void;
}) => {
  const activity = snapshot.agentActivities[agent.id] ?? 'idle';
  const pending = getPendingApprovals(snapshot.approvals, agent.id);
  const approval = pending[0];
  const task = getCurrentTask(snapshot.tasks, agent.id);
  const activeTask = task && isTaskActive(task.status) ? task : null;
  const externalSession =
    activity === 'external' ? snapshot.agentExternalSessions?.[agent.id] : undefined;
  return (
    <div className="mini-popover" role="dialog" aria-label={`${agent.displayName}の状況`}>
      <header>
        <Avatar name={agent.displayName} color={agent.avatarColor} src={avatarUrl} size="sm" />
        <strong>{agent.displayName}</strong>
        <span className="mini-popover__role">{ROLE_LABELS[agent.role]}</span>
        <ActivityBadge activity={activity} />
        <IconButton aria-label="閉じる" onClick={() => actions.select(null)}>
          <X size={13} aria-hidden="true" />
        </IconButton>
      </header>
      {approval ? (
        <p className="mini-popover__text" title={approval.detail}>
          <b>{approval.toolName}</b> {approval.summary}
          {pending.length > 1 && `（ほか${pending.length - 1}件）`}
        </p>
      ) : activeTask || !externalSession ? (
        <p className="mini-popover__text">
          {activeTask ? activeTask.title : '進行中の仕事はありません'}
        </p>
      ) : null}
      {externalSession && (
        <p className="mini-popover__text" title={describeExternalSessionDetail(externalSession)}>
          {describeExternalLocation(externalSession)}
        </p>
      )}
      <MiniPopoverActions
        approval={approval}
        activeTask={activeTask}
        approvalBusy={approval ? actions.isBusy(`approval:${approval.id}`) : false}
        stopBusy={activeTask ? actions.isBusy(`stop:${activeTask.id}`) : false}
        onDecide={actions.decide}
        onStopTask={actions.stopTask}
        onExpand={onExpand}
      />
    </div>
  );
};
