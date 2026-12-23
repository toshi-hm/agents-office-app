import { ShieldAlert } from 'lucide-react';
import type {
  Agent,
  ApprovalDecision,
  ApprovalRequest,
  DelegationPlanItem,
} from '@agents-office-app/domain';
import type { PlanDrafts } from '../../domain/approval/delegation-plan.ts';
import { ApprovalCard } from './ApprovalCard.tsx';

/** Every pending approval in the office, oldest first. */
export const ApprovalQueue = ({
  approvals,
  agents,
  drafts,
  isApprovalBusy,
  onDecide,
  onSelectAgent,
}: {
  approvals: readonly ApprovalRequest[];
  agents: readonly Agent[];
  drafts?: PlanDrafts | undefined;
  isApprovalBusy: (approvalId: string) => boolean;
  onDecide: (
    approvalId: string,
    decision: ApprovalDecision,
    delegations?: readonly DelegationPlanItem[],
  ) => void;
  onSelectAgent: (agentId: string) => void;
}) => {
  const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  return (
    <section>
      <h3 className="section-title">
        <ShieldAlert size={13} aria-hidden="true" />
        承認の順番待ち
      </h3>
      {approvals.length === 0 ? (
        <p className="empty">承認待ちはありません</p>
      ) : (
        approvals.map((approval) => (
          <ApprovalCard
            key={approval.id}
            approval={approval}
            agents={agents}
            agentName={names.get(approval.agentId) ?? '社員'}
            drafts={drafts}
            busy={isApprovalBusy(approval.id)}
            onDecide={onDecide}
            onSelectAgent={onSelectAgent}
          />
        ))
      )}
    </section>
  );
};
