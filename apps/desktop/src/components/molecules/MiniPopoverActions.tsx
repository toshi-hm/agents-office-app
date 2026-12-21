import { Check } from 'lucide-react';
import { OFFICE_APPROVAL_TOOL, PLAN_APPROVAL_TOOL } from '@agents-office-app/domain';
import type { ApprovalDecision, ApprovalRequest, Task } from '@agents-office-app/domain';

/** What can be done about the selected agent without leaving the mini office. */
export const MiniPopoverActions = ({
  approval,
  activeTask,
  approvalBusy,
  stopBusy,
  onDecide,
  onStopTask,
  onExpand,
}: {
  approval: ApprovalRequest | undefined;
  activeTask: Task | null;
  approvalBusy: boolean;
  stopBusy: boolean;
  onDecide: (approvalId: string, decision: ApprovalDecision) => void;
  onStopTask: (taskId: string) => void;
  onExpand: () => void;
}) => (
  <div className="mini-popover__actions">
    <button type="button" className="link" onClick={onExpand}>
      詳細を開く
    </button>
    {activeTask && (
      <button
        type="button"
        className="button button--danger-quiet"
        disabled={stopBusy}
        onClick={() => onStopTask(activeTask.id)}
      >
        停止
      </button>
    )}
    {approval && (
      <>
        <button
          type="button"
          className="button button--deny"
          disabled={approvalBusy}
          onClick={() => onDecide(approval.id, 'deny')}
        >
          却下
        </button>
        {approval.toolName === OFFICE_APPROVAL_TOOL || approval.toolName === PLAN_APPROVAL_TOOL ? (
          // The popover cannot show what would change or edit a plan, so allowing happens in the full office.
          <button type="button" className="button button--allow" onClick={onExpand}>
            内容を確認
          </button>
        ) : (
          <button
            type="button"
            className="button button--allow"
            disabled={approvalBusy}
            onClick={() => onDecide(approval.id, 'allow')}
          >
            <Check size={13} aria-hidden="true" />
            許可
          </button>
        )}
      </>
    )}
  </div>
);
